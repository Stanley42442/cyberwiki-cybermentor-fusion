export interface HedgeAttemptContext {
  model: string;
  signal: AbortSignal;
  onText: (chunk: string) => void;
}

export interface HedgeAttemptResult<T> {
  model: string;
  value: T;
  hedged: boolean;
  elapsedMs: number;
}

export interface HedgeStreamOptions<T> {
  models: readonly string[];
  hedgeMs: number;
  startAttempt: (
    model: string,
    signal: AbortSignal,
    onText: (chunk: string) => void,
  ) => Promise<T>;
  onText: (chunk: string) => void;
  onAttemptStart?: (model: string) => void;
  onAttemptSettled?: (
    model: string,
    outcome: "success" | "error",
    error?: unknown,
  ) => void;
  onHedgeStarted?: (
    model: string,
    afterMs: number,
    reason: "timer" | "primary_settled",
  ) => void;
  onWinner?: (model: string, afterMs: number) => void;
  onLoserAbort?: (model: string, winner: string) => void;
}

type Attempt<T> = {
  model: string;
  controller: AbortController;
  settled: boolean;
  sawText: boolean;
  promise: Promise<{ ok: true; value: T } | { ok: false; error: unknown }>;
};

type Event<T> =
  | { type: "text"; attempt: Attempt<T>; chunk: string }
  | {
    type: "settled";
    attempt: Attempt<T>;
    result: { ok: true; value: T } | { ok: false; error: unknown };
  };

/**
 * Starts the first model immediately and starts the second after hedgeMs unless
 * the first fails first. The first visible-text event owns the stream. All
 * subsequent chunks from other attempts are ignored and their requests aborted.
 */
export async function runHedgedStream<T>(
  options: HedgeStreamOptions<T>,
): Promise<HedgeAttemptResult<T>> {
  if (!options.models.length) {
    throw new Error("At least one Gemini model is required");
  }

  const startedAt = Date.now();
  const attempts: Attempt<T>[] = [];
  const events: Event<T>[] = [];
  let wake: (() => void) | undefined;
  let winner: Attempt<T> | undefined;
  let hedgeTimer: ReturnType<typeof setTimeout> | undefined;
  let hedged = false;

  const push = (event: Event<T>) => {
    events.push(event);
    wake?.();
    wake = undefined;
  };
  const nextEvent = async (): Promise<Event<T>> => {
    while (!events.length) {
      await new Promise<void>((resolve) => {
        wake = resolve;
      });
    }
    return events.shift()!;
  };

  const launch = (model: string): Attempt<T> => {
    const attempt: Attempt<T> = {
      model,
      controller: new AbortController(),
      settled: false,
      sawText: false,
      promise: Promise.resolve({
        ok: false,
        error: new Error("Attempt not started"),
      }),
    };
    attempts.push(attempt);
    options.onAttemptStart?.(model);
    attempt.promise = (async () => {
      try {
        const value = await options.startAttempt(
          model,
          attempt.controller.signal,
          (chunk) => {
            if (!chunk || attempt.controller.signal.aborted) return;
            attempt.sawText = true;
            if (winner === attempt) options.onText(chunk);
            else if (!winner) push({ type: "text", attempt, chunk });
          },
        );
        return { ok: true as const, value };
      } catch (error) {
        return { ok: false as const, error };
      } finally {
        attempt.settled = true;
      }
    })();
    void attempt.promise.then((result) => {
      options.onAttemptSettled?.(
        model,
        result.ok ? "success" : "error",
        result.ok ? undefined : result.error,
      );
      push({ type: "settled", attempt, result });
    });
    return attempt;
  };

  const startHedge = (reason: "timer" | "primary_settled") => {
    if (hedged || winner || options.models.length < 2) return;
    hedged = true;
    if (hedgeTimer) clearTimeout(hedgeTimer);
    const model = options.models[1];
    options.onHedgeStarted?.(model, Date.now() - startedAt, reason);
    launch(model);
  };

  launch(options.models[0]);
  if (options.models.length > 1) {
    hedgeTimer = setTimeout(
      () => startHedge("timer"),
      Math.max(0, options.hedgeMs),
    );
  }

  const errors: unknown[] = [];
  while (true) {
    const event = await nextEvent();

    if (event.type === "text") {
      if (!winner) {
        winner = event.attempt;
        if (hedgeTimer) clearTimeout(hedgeTimer);
        options.onWinner?.(winner.model, Date.now() - startedAt);
        for (const loser of attempts) {
          if (loser === winner || loser.settled) continue;
          loser.controller.abort(
            new DOMException(
              `Hedge lost to ${winner.model}`,
              "AbortError",
            ),
          );
          options.onLoserAbort?.(loser.model, winner.model);
        }
      }
      if (event.attempt === winner) options.onText(event.chunk);

      // Once visible output exists, only the winner can own the response.
      if (winner === event.attempt) {
        const result = await winner.promise;
        if (result.ok) {
          if (hedgeTimer) clearTimeout(hedgeTimer);
          return {
            model: winner.model,
            value: result.value,
            hedged,
            elapsedMs: Date.now() - startedAt,
          };
        }
        if (hedgeTimer) clearTimeout(hedgeTimer);
        throw result.error;
      }
      continue;
    }

    if (event.result.ok) {
      // A clean HTTP/SSE close without visible text is still a failed attempt.
      if (!event.attempt.sawText) {
        errors.push(
          new Error(`${event.attempt.model} completed without visible text`),
        );
      }
    } else {
      errors.push(event.result.error);
    }

    if (!winner && !hedged && event.attempt.model === options.models[0]) {
      startHedge("primary_settled");
    }

    if (
      !winner && hedged && attempts.length === 2 &&
      attempts.every((item) => item.settled)
    ) {
      if (hedgeTimer) clearTimeout(hedgeTimer);
      throw new AggregateError(
        errors,
        "Both Gemini hedge attempts failed before visible text",
      );
    }

    if (!winner && options.models.length === 1 && event.attempt.settled) {
      throw event.result.ok
        ? new Error(`${event.attempt.model} completed without visible text`)
        : event.result.error;
    }
  }
}

/** Cache the first refund promise so concurrent failure paths can never refund twice. */
export function onceAsync<T>(
  operation: () => T | PromiseLike<T>,
): () => Promise<T> {
  let pending: Promise<T> | undefined;
  return () => {
    if (!pending) pending = Promise.resolve().then(operation);
    return pending;
  };
}
