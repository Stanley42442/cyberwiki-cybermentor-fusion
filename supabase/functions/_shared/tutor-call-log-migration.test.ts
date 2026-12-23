const migrationPath = "supabase/migrations/20261223010000_tutor_call_logs.sql";

Deno.test("tutor call log migration enforces admin-only reads and service-role writes", async () => {
  const sql = await Deno.readTextFile(migrationPath);
  const required = [
    "alter table public.tutor_call_logs enable row level security",
    "revoke all on table public.tutor_call_logs from anon, authenticated",
    "grant select on table public.tutor_call_logs to authenticated",
    "grant all on table public.tutor_call_logs to service_role",
    "using ((select public.is_admin()))",
    "created_at < now() - interval '30 days'",
    "on public.tutor_call_logs (created_at desc)",
    "on public.tutor_call_logs (request_id)",
  ];
  for (const fragment of required) {
    if (!sql.toLowerCase().includes(fragment.toLowerCase())) {
      throw new Error("Tutor call log migration is missing: " + fragment);
    }
  }
});

Deno.test("tutor call log migration constrains sensitive text fields", async () => {
  const sql = await Deno.readTextFile(migrationPath);
  for (const column of ["system_prompt", "output", "error"]) {
    if (!sql.includes("char_length(" + column + ") <= 100000")) {
      throw new Error("Missing 100,000-character database limit for " + column);
    }
  }
});
