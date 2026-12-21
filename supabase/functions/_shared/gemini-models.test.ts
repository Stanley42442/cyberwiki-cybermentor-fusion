import { deepStrictEqual } from "node:assert";
import { forModel } from "./gemini-models.ts";

Deno.test("each Gemini generation gets the thinking setting it accepts", () => {
  const p = (thinkingBudget: number) => ({ generationConfig: { thinkingConfig: { thinkingBudget } } });
  deepStrictEqual(forModel("gemini-3.1-flash-lite", p(0)), p(0));
  deepStrictEqual(forModel("gemini-3.5-flash-lite", p(0)).generationConfig.thinkingConfig, { thinkingLevel: "minimal" });
  deepStrictEqual(forModel("gemini-3.5-flash-lite", p(512)).generationConfig.thinkingConfig, { thinkingLevel: "low" });
});
