import {
  composeGeminiSystem,
  type ProviderOutcome,
  sanitizeGeminiErrorText,
  serveTutorProviders,
  shouldTryGroqFallback,
  type TutorProvider,
  tutorProviderOrder,
} from "./provider-order.ts";

Deno.test("Gemini is the default tutor provider", () => {
  if (tutorProviderOrder(undefined).join(",") !== "gemini,groq") {
    throw new Error("Gemini must be first by default");
  }
});

Deno.test("TUTOR_PRIMARY=groq explicitly reverses provider order", () => {
  if (tutorProviderOrder("groq").join(",") !== "groq,gemini") {
    throw new Error("Groq override was not applied");
  }
});

Deno.test("unknown provider values safely retain Gemini as primary", () => {
  if (tutorProviderOrder("unknown").join(",") !== "gemini,groq") {
    throw new Error("Unknown values must default to Gemini");
  }
});

Deno.test(
  "runtime Gemini wrapper invokes the actual provider attempt callback",
  async () => {
    let called = false;
    const result = await (await import("./provider-order.ts")).serveWithGemini(
      async () => {
        called = true;
        return "done" as ProviderOutcome;
      },
    );
    if (!called || result !== "done") {
      throw new Error("Gemini wrapper did not invoke its attempt");
    }
  },
);

Deno.test(
  "runtime Groq wrapper only yields before visible output",
  async () => {
    let failure = "";
    const outcome = await (await import("./provider-order.ts")).serveWithGroq(
      async () => {
        throw new Error("provider unavailable");
      },
      () => false,
      () => {},
      (error) => {
        failure = error.message;
      },
    );
    if (outcome !== "failed_before_text" || failure !== "provider unavailable") {
      throw new Error("Expected safe pre-output failure");
    }
    let rejected = false;
    try {
      await (await import("./provider-order.ts")).serveWithGroq(
        async () => {
          throw new Error("stream interrupted");
        },
        () => true,
        () => {},
        () => {},
      );
    } catch {
      rejected = true;
    }
    if (!rejected) throw new Error("Post-output failure must propagate");
  },
);

Deno.test("Gemini pre-output failure falls through to Groq", async () => {
  const calls: TutorProvider[] = [];
  const result = await serveTutorProviders("gemini", {
    gemini: (): Promise<ProviderOutcome> => {
      calls.push("gemini");
      return Promise.resolve("failed_before_text");
    },
    groq: (): Promise<ProviderOutcome> => {
      calls.push("groq");
      return Promise.resolve("done");
    },
  });
  if (result !== "done" || calls.join(",") !== "gemini,groq") {
    throw new Error(`Unexpected fallback sequence: ${calls.join(",")}`);
  }
});

Deno.test("Groq override serves Groq first and only then tries Gemini", async () => {
  const calls: TutorProvider[] = [];
  const result = await serveTutorProviders("groq", {
    groq: (): Promise<ProviderOutcome> => {
      calls.push("groq");
      return Promise.resolve("done");
    },
    gemini: (): Promise<ProviderOutcome> => {
      calls.push("gemini");
      return Promise.resolve("done");
    },
  });
  if (result !== "done" || calls.join(",") !== "groq") {
    throw new Error(`Groq was not tried first: ${calls.join(",")}`);
  }
});

Deno.test("mid-stream failure propagates and never invokes the other provider", async () => {
  const calls: TutorProvider[] = [];
  let rejected = false;
  try {
    await serveTutorProviders("gemini", {
      gemini: (): Promise<ProviderOutcome> => {
        calls.push("gemini");
        return Promise.reject(
          new Error("stream interrupted after visible output"),
        );
      },
      groq: (): Promise<ProviderOutcome> => {
        calls.push("groq");
        return Promise.resolve("done");
      },
    });
  } catch {
    rejected = true;
  }
  if (!rejected || calls.join(",") !== "gemini") {
    throw new Error(
      `Mid-stream failure incorrectly switched providers: ${calls.join(",")}`,
    );
  }
});

Deno.test("both providers failing before output returns failed", async () => {
  const result = await serveTutorProviders("gemini", {
    gemini: () => Promise.resolve("failed_before_text"),
    groq: () => Promise.resolve("failed_before_text"),
  });
  if (result !== "failed") throw new Error("Expected total provider failure");
});

Deno.test("provider error sanitizer preserves letters and replaces line breaks", () => {
  const actual = sanitizeGeminiErrorText("rate limit error\r\nretry");
  if (actual !== "rate limit error retry") {
    throw new Error(`Unexpected sanitized text: ${actual}`);
  }
});

Deno.test("Groq fallback is allowed only before Gemini emits text", () => {
  if (!shouldTryGroqFallback("gemini", false)) {
    throw new Error("Expected pre-output Gemini failure to allow fallback");
  }
  if (shouldTryGroqFallback("gemini", true)) {
    throw new Error("Must not switch after visible output");
  }
  if (shouldTryGroqFallback("groq", false)) {
    throw new Error("Groq-primary mode must not retry itself as fallback");
  }
});

Deno.test("Gemini prompt composition preserves the legacy prompt when priority is absent", () => {
  const core = "core rules and lesson card material";
  if (composeGeminiSystem(core) !== core) {
    throw new Error("No-priority Gemini prompt must remain unchanged");
  }
  const composed = composeGeminiSystem(
    core,
    [{ text: "lesson state" }],
    "student style",
  );
  if (
    composed !==
      "core rules and lesson card material\n\nlesson state\n\nstudent style"
  ) {
    throw new Error("Gemini priority prompt order changed");
  }
});
