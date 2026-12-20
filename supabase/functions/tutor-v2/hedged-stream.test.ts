import { onceAsync, runHedgedStream } from "./hedged-stream.ts";

Deno.test("fast first Gemini attempt wins without starting the hedge", async () => {
  const started: string[] = [];
  const output: string[] = [];
  const result = await runHedgedStream({
    models: ["gemini-fast", "gemini-hedge"],
    hedgeMs: 30,
    startAttempt: (model, _signal, emit) => {
      started.push(model);
      emit("fast response");
      return Promise.resolve({ finish: "STOP" });
    },
    onText: (chunk) => output.push(chunk),
  });

  if (result.model !== "gemini-fast") {
    throw new Error("Fast model did not win");
  }
  if (started.join(",") !== "gemini-fast") {
    throw new Error("Hedge started unnecessarily");
  }
  if (output.join("") !== "fast response") {
    throw new Error("Unexpected emitted output");
  }
  if (result.hedged) {
    throw new Error("Fast request was incorrectly counted as hedged");
  }
});

Deno.test("slow first attempt starts the hedge and the second model wins", async () => {
  const started: string[] = [];
  const aborted: string[] = [];
  const hedgeEvents: string[] = [];
  const result = await runHedgedStream({
    models: ["gemini-slow", "gemini-fast"],
    hedgeMs: 8,
    startAttempt: async (model, signal, emit) => {
      started.push(model);
      if (model === "gemini-slow") {
        await new Promise<void>((_resolve, reject) => {
          signal.addEventListener("abort", () => reject(signal.reason), {
            once: true,
          });
        });
      }
      emit("winner");
      return { model };
    },
    onText: () => {},
    onHedgeStarted: (model, _after, reason) =>
      hedgeEvents.push(model + ":" + reason),
    onLoserAbort: (model) => aborted.push(model),
  });

  if (result.model !== "gemini-fast" || !result.hedged) {
    throw new Error("Hedge did not win");
  }
  if (started.join(",") !== "gemini-slow,gemini-fast") {
    throw new Error("Unexpected attempt order");
  }
  if (aborted.join(",") !== "gemini-slow") {
    throw new Error("Loser was not aborted");
  }
  if (hedgeEvents.join(",") !== "gemini-fast:timer") {
    throw new Error("Hedge start was not recorded");
  }
});

Deno.test("a fast primary failure starts the second attempt immediately", async () => {
  const started: string[] = [];
  const reasons: string[] = [];
  const result = await runHedgedStream({
    models: ["gemini-unavailable", "gemini-backup"],
    hedgeMs: 500,
    startAttempt: (model, _signal, emit) => {
      started.push(model);
      if (model === "gemini-unavailable") {
        return Promise.reject(new Error("HTTP 503"));
      }
      emit("backup text");
      return Promise.resolve("backup");
    },
    onText: () => {},
    onHedgeStarted: (_model, _after, reason) => reasons.push(reason),
  });

  if (result.model !== "gemini-backup") {
    throw new Error("Backup model did not win");
  }
  if (started.join(",") !== "gemini-unavailable,gemini-backup") {
    throw new Error("Backup did not start immediately");
  }
  if (reasons.join(",") !== "primary_settled") {
    throw new Error("Early-failure hedge reason missing");
  }
});

Deno.test("both Gemini attempts failing before text rejects for provider fallback", async () => {
  let rejected = false;
  try {
    await runHedgedStream({
      models: ["gemini-one", "gemini-two"],
      hedgeMs: 50,
      startAttempt: (model) =>
        Promise.reject(new Error(model + " unavailable")),
      onText: () => {},
    });
  } catch (error) {
    rejected = error instanceof AggregateError &&
      error.errors.length === 2 &&
      String(error.message).includes("before visible text");
  }
  if (!rejected) {
    throw new Error("Expected both pre-output failures to be reported");
  }
});

Deno.test("only the winning attempt can emit text, including after loser cancellation", async () => {
  const output: string[] = [];
  let losingSignal: AbortSignal | undefined;
  const result = await runHedgedStream({
    models: ["gemini-late", "gemini-hedge"],
    hedgeMs: 5,
    startAttempt: async (model, signal, emit) => {
      if (model === "gemini-late") {
        losingSignal = signal;
        await new Promise((resolve) => setTimeout(resolve, 25));
        emit("loser text");
        return "late";
      }
      emit("winner text");
      await new Promise((resolve) => setTimeout(resolve, 2));
      emit(" more winner text");
      return "hedged";
    },
    onText: (chunk) => output.push(chunk),
  });

  if (result.model !== "gemini-hedge") throw new Error("Wrong attempt won");
  if (output.join("") !== "winner text more winner text") {
    throw new Error(
      "Loser text leaked into the client stream: " + output.join(""),
    );
  }
  if (!losingSignal?.aborted) {
    throw new Error("Loser request was not cancelled");
  }
});

Deno.test("hedge winner and loser abort callbacks expose monitoring lifecycle", async () => {
  const events: string[] = [];
  await runHedgedStream({
    models: ["primary", "secondary"],
    hedgeMs: 4,
    startAttempt: async (model, signal, emit) => {
      if (model === "primary") {
        await new Promise<void>((_resolve, reject) => {
          signal.addEventListener("abort", () => reject(signal.reason), {
            once: true,
          });
        });
      }
      emit("ok");
      return model;
    },
    onText: () => {},
    onWinner: (model) => events.push("winner:" + model),
    onLoserAbort: (model, winner) =>
      events.push("abort:" + model + "->" + winner),
  });
  if (events.join(",") !== "winner:secondary,abort:primary->secondary") {
    throw new Error(
      "Missing winner/abort lifecycle events: " + events.join(","),
    );
  }
});

Deno.test("refund operation is executed once even when multiple failure paths call it", async () => {
  let calls = 0;
  const refund = onceAsync(async () => {
    calls++;
    await Promise.resolve();
    return "refunded";
  });
  const results = await Promise.all([refund(), refund(), refund()]);
  if (calls !== 1 || results.some((result) => result !== "refunded")) {
    throw new Error("Refund was not exactly-once");
  }
});
