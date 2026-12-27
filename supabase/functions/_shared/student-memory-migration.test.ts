const migrationPath = "supabase/migrations/20261227000000_student_memory.sql";
const rollbackPath = "supabase/migrations/down/20261227000000_student_memory.down.sql";
Deno.test("Task E migration creates only additive private memory and service-only throttles", async () => {
  const sql = (await Deno.readTextFile(migrationPath)).toLowerCase();
  const required = [
    "create table if not exists public.student_memory",
    "user_id uuid primary key references auth.users(id) on delete cascade",
    "data jsonb not null",
    "alter table public.student_memory enable row level security",
    "create policy student_memory_select_own",
    "using ((select auth.uid()) = user_id)",
    "revoke all on table public.student_memory from anon, authenticated",
    "grant select on table public.student_memory to authenticated",
    "grant all on table public.student_memory to service_role",
    "create table if not exists public.student_memory_update_limits",
    "create table if not exists public.student_memory_update_cursors",
    "create policy student_memory_update_limits_deny_clients",
    "create policy student_memory_update_cursors_deny_clients",
    "call_count < 20",
    "interval '2 minutes'",
    "security definer",
    "set search_path = public",
    "revoke all on function public.begin_student_memory_update(uuid) from public, anon, authenticated",
    "grant execute on function public.begin_student_memory_update(uuid) to service_role",
  ];
  for (const fragment of required) if (!sql.includes(fragment)) throw new Error("Task E migration missing: " + fragment);
  for (const forbidden of ["drop table", "drop column", "truncate ", "delete from public.", "update public.student_learning_prefs"]) {
    if (sql.includes(forbidden)) throw new Error("Task E migration must remain additive: " + forbidden);
  }
});
Deno.test("Task E rollback removes only its new objects", async () => {
  const sql = (await Deno.readTextFile(rollbackPath)).toLowerCase();
  for (const fragment of ["drop function if exists public.finish_student_memory_update", "drop function if exists public.begin_student_memory_update", "drop table if exists public.student_memory_update_cursors", "drop table if exists public.student_memory_update_limits", "drop table if exists public.student_memory"]) {
    if (!sql.includes(fragment)) throw new Error("Task E rollback missing: " + fragment);
  }
  if (/drop table public\.(?!student_memory)/.test(sql)) throw new Error("Task E rollback drops an unrelated table");
});
Deno.test("memory Edge Functions derive ownership from verified JWTs and do not reserve tutor calls", async () => {
  const profile = await Deno.readTextFile("supabase/functions/memory-profile/index.ts");
  const update = await Deno.readTextFile("supabase/functions/memory-update/index.ts");
  for (const source of [profile, update]) {
    if (!source.includes("sb.auth.getUser(token)")) throw new Error("Memory function must verify the bearer token");
    if (/body\??\.(?:user_id|userId)/.test(source)) throw new Error("Memory function must not trust a body-supplied user ID");
  }
  const request = await Deno.readTextFile("supabase/functions/_shared/memory-update-request.ts");
  if (!request.includes('export const MEMORY_UPDATE_MODEL = "gemini-3.1-flash-lite"')) {
    throw new Error("Background memory must use the lightweight summary model");
  }
  if (!update.includes("buildGeminiMemoryUpdateRequest(key, prompt)")) {
    throw new Error("Background memory must use the credential-safe request builder");
  }
  if (update.includes("generateContent?key=")) throw new Error("Gemini API keys must not appear in request URLs");
  if (update.includes("reserve_ai_call")) throw new Error("Background memory must not consume tutor allowance");
});
