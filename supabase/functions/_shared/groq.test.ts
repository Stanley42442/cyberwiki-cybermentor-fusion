import { ok as assert, strictEqual as assertEquals } from "node:assert";
import { groqMessages } from "./groq.ts";

Deno.test("trims a long prompt but keeps rules, preferences and the latest message", () => {
  const turn = (text: string) => ({ role: "user", parts: [{ text }] });
  const msgs = groqMessages("RULES" + "x".repeat(30_000) + "PREFS", [turn("old".repeat(2000)), turn("latest")]);
  assert(msgs[0].content.startsWith("RULES") && msgs[0].content.endsWith("PREFS"));
  assertEquals(msgs.at(-1)!.content, "latest");
  assert(msgs.reduce((n, m) => n + m.content.length, 0) < 13_100);
});
