// deno-lint-ignore no-import-prefix
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { applyStudentMemoryPatch, normalizeStudentMemory, seedStudentMemory } from "../_shared/student-memory.ts";
import type { MemoryDatabase, MemoryJson } from "../_shared/memory-database.ts";
const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type", "Access-Control-Allow-Methods": "GET, PATCH, OPTIONS" };
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });
async function readOrSeed(sb: ReturnType<typeof createClient<MemoryDatabase>>, userId: string) {
  const { data: existing, error: readError } = await sb.from("student_memory").select("data").eq("user_id", userId).maybeSingle();
  if (readError) throw readError;
  if (existing) return normalizeStudentMemory(existing.data);
  const { data: prefs } = await sb.from("student_learning_prefs").select("depth, tone, example_style").eq("user_id", userId).maybeSingle();
  const seeded = seedStudentMemory(prefs);
  const { error: insertError } = await sb.from("student_memory").insert({ user_id: userId, data: seeded as unknown as MemoryJson });
  if (insertError && insertError.code !== "23505") throw insertError;
  const { data: row, error } = await sb.from("student_memory").select("data").eq("user_id", userId).single();
  if (error) throw error;
  return normalizeStudentMemory(row.data);
}
Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "GET" && req.method !== "PATCH") return json({ error: "GET or PATCH only" }, 405);
  try {
    const sb = createClient<MemoryDatabase>(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
    const token = req.headers.get("Authorization")?.replace(/^Bearer\s+/i, "") ?? "";
    const { data: { user }, error: authError } = await sb.auth.getUser(token);
    if (authError || !user) return json({ error: "Unauthorised" }, 401);
    if (req.method === "GET") return json({ profile: await readOrSeed(sb, user.id) });
    const patch = await req.json().catch(() => ({}));
    if (!patch || typeof patch !== "object" || Array.isArray(patch)) return json({ error: "Invalid profile update" }, 400);
    const current = await readOrSeed(sb, user.id);
    const profile = applyStudentMemoryPatch(current, patch);
    const { error } = await sb.from("student_memory").upsert({ user_id: user.id, data: profile as unknown as MemoryJson, updated_at: new Date().toISOString() }, { onConflict: "user_id" });
    if (error) throw error;
    return json({ profile });
  } catch (error) {
    console.error("[memory-profile] request failed:", error);
    return json({ error: "Could not update your learning notes" }, 500);
  }
});
