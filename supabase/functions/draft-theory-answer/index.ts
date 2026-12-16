// Admin-only: drafts a model answer for a theory past question from the course study note.
// Saved as a draft; students see nothing until an admin approves it.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

// Background work: Gemma first, fast model if it fails.
const MODELS = ["gemma-4-31b-it", "gemini-3.1-flash-lite"];

/** Keeps the paragraphs that share the most words with the question. */
function relevant(note: string, question: string, limit = 24000): string {
  const words = new Set(question.toLowerCase().match(/[a-z]{4,}/g) ?? []);
  const parts = note.split(/\n{2,}/).map((text, i) => ({
    text,
    i,
    score: (text.toLowerCase().match(/[a-z]{4,}/g) ?? []).filter((w) => words.has(w)).length,
  }));
  let used = 0;
  return parts.sort((a, b) => b.score - a.score)
    .filter((p) => (used += p.text.length) <= limit)
    .sort((a, b) => a.i - b.i).map((p) => p.text).join("\n\n");
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "POST only" }, 405);
  try {
    const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
    const token = req.headers.get("Authorization")?.replace("Bearer ", "") ?? "";
    const { data: { user } } = await sb.auth.getUser(token);
    if (!user) return json({ error: "Unauthorised" }, 401);
    const { data: caller } = await sb.from("profiles").select("tier").eq("id", user.id).maybeSingle();
    if (caller?.tier !== "admin") return json({ error: "Forbidden" }, 403);

    const { questionId } = await req.json().catch(() => ({}));
    if (typeof questionId !== "string") return json({ error: "questionId required" }, 400);
    const { data: q } = await sb.from("past_questions")
      .select("course_id, question_text, marks").eq("id", questionId).maybeSingle();
    if (!q) return json({ error: "Question not found" }, 404);
    const { data: existing } = await sb.from("past_question_answers")
      .select("status").eq("question_id", questionId).maybeSingle();
    if (existing?.status === "approved") return json({ error: "Answer already approved" }, 409);
    const { data: note } = await sb.from("study_notes").select("content").eq("course_id", q.course_id).maybeSingle();
    if (!note?.content) return json({ error: "No study note for this course" }, 404);

    const prompt = `Write a model exam answer${q.marks ? ` worth ${q.marks} marks` : ""} to this question, using only the course material. If the material does not cover part of it, say which part.\n\nQUESTION:\n${q.question_text}\n\nCOURSE MATERIAL:\n${relevant(note.content, q.question_text)}`;
    const keys = (Deno.env.get("GEMINI_API_KEYS") ?? "").split(",").map((k) => k.trim()).filter(Boolean);
    for (const model of MODELS) {
      for (const key of keys.slice(0, 3)) {
        const r = await fetch(
          `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${key}`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              contents: [{ role: "user", parts: [{ text: prompt }] }],
              generationConfig: { maxOutputTokens: 4096, temperature: 0.2 },
            }),
            signal: AbortSignal.timeout(60_000),
          },
        ).catch(() => null);
        if (!r?.ok) continue;
        const d = await r.json();
        const answer = ((d.candidates?.[0]?.content?.parts ?? []) as { text?: string; thought?: boolean }[])
          .filter((p) => p.text && !p.thought).map((p) => p.text).join("").trim();
        if (!answer) continue;
        const { error } = await sb.from("past_question_answers").upsert(
          { question_id: questionId, answer, status: "draft", model, updated_at: new Date().toISOString() },
        );
        if (error) throw new Error(error.message);
        return json({ answer, model });
      }
    }
    return json({ error: "All models failed" }, 502);
  } catch (e) {
    console.error("[draft-theory-answer]", e);
    return json({ error: "Unexpected error" }, 500);
  }
});
